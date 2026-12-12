import hashlib
import re

from economy_data import integer, rawcode
from extract import string_sections
from jakiro_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def require(body, pattern):
    found = re.search(pattern, body)
    if not found:
        raise ValueError('Pandaren Brewmaster original source changed: ' + pattern)
    return found


def scepter(combat, bodies, variant):
    table = combat.tables['AbilityData']
    book = rawcode(require(bodies['EF1'], r'EE1==1315988077 then\nreturn (\d+)')[1])
    if table[table[book]['DataA1']]['DataC1'] != 'A0MQ,' + variant['id']:
        raise ValueError('Primal Split replacement changed')
    alias = require(bodies['ED1'], r'EE1==1315988077 then\nreturn (\w+)')[1]
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = set()
    native = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        names = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if item and names & aliases:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.add(ident)
            if alias in names:
                native.append(ident)
    if len(native) != 1 or native[0] not in items or 'set FDO=ED1(B71)' not in bodies['F9O']:
        raise ValueError('Primal Split inventory mapping changed')
    return {'book': book, 'ability': variant['id'], 'levels': variant['levels'], 'nativeInventoryItemId': native[0], 'itemIds': sorted(items)}


def projectile(combat, functions):
    result = original_effect(combat, functions['Missileart'])
    result.update({'speed': integer(functions['Missilespeed']), 'arcBasisPoints': integer(functions['Missilearc'], 10000)})
    return result


def brawler_data(combat, bodies, spell):
    source = bodies['RI5']
    base = require(source, r'Z7O\+(\d+)-(\d+)\*SUI')
    table = combat.tables['AbilityData']
    book, marker = [rawcode(value) for value in re.findall(r'IA1\(SFI,(\d+)\)', source)]
    guaranteed = table[book]['DataA1']
    functions = combat.ability_func[marker]
    if table[guaranteed]['DataA1'] != '100' or table[guaranteed]['code'] != 'AOcr':
        raise ValueError('Brawler forced critical changed')
    for level in spell['levels']:
        r = str(level['rank'])
        fields = spell['nativeFields']
        level.update({'chanceBasisPoints': integer(fields['DataA' + r], 100), 'evasionBasisPoints': integer(fields['DataD' + r], 10000),
                      'criticalBasisPoints': integer(fields['DataB' + r], 10000), 'idleMs': integer(base[1], 1000) - level['rank'] * integer(base[2], 1000)})
    spell.update({
        'book': book, 'forcedAbility': guaranteed, 'forcedCriticalBasisPoints': integer(table[guaranteed]['DataB1'], 10000),
        'neverMiss': table[guaranteed]['DataE1'] == '1', 'marker': marker, 'weapon': original_effect(combat, functions['TargetArt'], functions['Targetattach']),
        'minimumExclusive': integer(require(bodies['TU5'], r'GetEventDamage\(\)>(\d+)')[1], 100),
        'excludedThresholdUnits': [rawcode(number) for number in re.findall(r'GetUnitTypeId\(P8I\)==(\d+)', bodies['TU5'])],
        'pollMs': integer(require(bodies['RO5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'watchMs': integer(require(bodies['R05'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000),
        'forcedFields': table[guaranteed],
    })


def split_data(combat, bodies, split, variant):
    table = combat.tables['AbilityData']
    units = {}
    for spell in [split, variant]:
        for level in spell['levels']:
            level['units'] = spell['nativeFields']['DataA' + str(level['rank'])].split(',')
            for key in level['units']:
                if key in units:
                    continue
                unit = unit_data(combat, key)
                unit['castPointMs'] = integer(combat.tables['UnitWeapons'][key].get('castpt', 0), 1000)
                portrait = unit['model'][:-4] + '_portrait.mdx'
                unit['portrait'] = combat.resource(portrait) if combat.store.contains(portrait) else unit['model']
                units[key] = unit
    inherited = [rawcode(value) for value in re.findall(r'call IA1\(P8I,(\d+)\)', bodies['TN5'])]
    roles = ['fire', 'storm', 'earth']
    flames = []
    for level in split['levels']:
        for key, role in zip(level['units'], roles):
            units[key]['element'] = role
            if str(int.from_bytes(key.encode(), 'big')) not in bodies['TN5']:
                raise ValueError('Primal Split summon registration changed')
        ident = next(key for key in units[level['units'][0]]['nativeAbilityIds'] if table[key]['code'] == 'Apig')
        fields = table[ident]
        flames.append({'id': ident, 'damageHundredths': integer(fields['DataA1'], 100), 'radius': integer(fields['Area1']), 'periodMs': integer(fields['Dur1'], 1000)})
    fire = buff_data(combat, table[flames[0]['id']]['BuffID1'])
    crush = next(key for key in units[split['levels'][0]['units'][2]]['nativeAbilityIds'] if table[key]['code'] == 'Awar')
    fields = table[crush]
    radiance_item = rawcode(require(bodies['TN5'], r'EA1\(P7I,(\d+)\)')[1])
    radiance = rawcode(require(bodies['TN5'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    radiance_art = combat.ability_func[radiance]
    proxy = unit_data(combat, rawcode(require(bodies['TN5'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]))
    units[proxy['id']] = proxy
    functions = split['nativeFunctions']
    split.update({
        'scepter': scepter(combat, bodies, variant), 'inherited': inherited,
        'followMs': integer(require(bodies['TN5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'proxy': proxy, 'radianceItem': radiance_item, 'radiance': {'id': radiance, 'radius': integer(table[radiance]['Area1']), 'damageHundredths': integer(table[radiance]['DataA1'], 100), 'effect': original_effect(combat, radiance_art['TargetArt'], radiance_art['Targetattach'])},
        'immolation': flames, 'fire': fire, 'fireHit': original_effect(combat, fire['nativeFunctions']['Specialart'], fire['nativeFunctions']['Specialattach']),
        'pulverize': {'ability': crush, 'chanceBasisPoints': integer(fields['DataA1'], 100), 'damageHundredths': integer(fields['DataB1'], 100), 'fullRadius': integer(fields['DataC1']), 'halfRadius': integer(fields['DataD1']), 'nativeFields': fields},
        'missiles': [original_effect(combat, path) for path in functions['Missileart'].split(',')], 'special': original_effect(combat, functions['Specialart']),
        'speed': integer(functions['Missilespeed']), 'arcBasisPoints': integer(functions['Missilearc'], 10000), 'sound': 'brewmasterSplit',
        'arrival': original_effect(combat, combat.ability_func[split['nativeFields']['BuffID1']]['Effectart']),
    })
    return units


def build_brewmaster(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ('TL5 TM5 TN5 TP5 TQ5 P41 TU5 R05 RI5 RO5 R25 P51 GT1 P3I EA1 OPO MGO IA1 IC1 ED1 EF1 EH1 F9O P25 RZ5 WF1 main').split()
    bodies = {name: combat.function(name) for name in names}
    for key in ['P41', 'P51']:
        if 'call ExecuteFunc("' + key + '")' not in bodies['WF1']:
            raise ValueError('Missing Pandaren Brewmaster trigger ' + key)
    raw = combat.tables['UnitAbilities']['Npbm']['heroAbilList'].split(',')
    skills = sorted([key for key in raw if key != 'Aamk'], key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    if skills != ['A06M', 'Acdh', 'A0MX', 'A0MQ']:
        raise ValueError('Pandaren Brewmaster command order changed')
    variant = rawcode(require(bodies['P25'], r'RZ5\(1093684561,(\d+)\)')[1])
    actions = [*skills, variant, 'ACtb', 'Adsm', 'ACcy', 'ANwk']
    abilities = {key: combat.ability(key) for key in actions}
    for index, (key, ability) in enumerate(abilities.items()):
        functions = combat.ability_func[key]
        ability.update({'target': ['none', 'unit', 'passive', 'none', 'none', 'unit', 'point', 'unit', 'none'][index], 'kind': 'passive' if index == 2 else 'active',
                        'nativeFunctions': functions, 'targetTypes': ability['nativeFields']['targs1'].split(','), 'animation': functions.get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
        for level in ability['levels']:
            suffix = str(level['rank'])
            level['unitDurationMs'] = integer(ability['nativeFields'].get('Dur' + suffix, 0), 1000)
    clap, haze, brawler, split, enhanced, bolt, dispel, cyclone, wind = [abilities[key] for key in actions]
    for level in clap['levels']:
        rank = str(level['rank'])
        fields = clap['nativeFields']
        level.update({'damageHundredths': integer(fields['DataA' + rank], 100), 'moveSlowBasisPoints': integer(fields['DataC' + rank], 10000), 'attackSlowBasisPoints': integer(fields['DataD' + rank], 10000)})
    clap.update({'effect': original_effect(combat, clap['nativeFunctions']['Casterart'], clap['nativeFunctions']['Casterattach']), 'buff': buff_data(combat, clap['nativeFields']['BuffID1'])})
    for level in haze['levels']:
        rank = str(level['rank'])
        level.update({'missBasisPoints': integer(haze['nativeFields']['DataB' + rank], 10000), 'moveSlowBasisPoints': integer(haze['nativeFields']['DataC' + rank], 10000)})
    haze.update({'buff': buff_data(combat, haze['nativeFields']['BuffID1']), 'projectile': projectile(combat, haze['nativeFunctions'])})
    brawler_data(combat, bodies, brawler)
    units = split_data(combat, bodies, split, enhanced)
    bolt['levels'][0]['damageHundredths'] = integer(bolt['nativeFields']['DataA1'], 100)
    bolt.update({'buff': buff_data(combat, bolt['nativeFields']['BuffID1']), 'projectile': projectile(combat, bolt['nativeFunctions'])})
    dispel.update({'effect': original_effect(combat, dispel['nativeFunctions']['Targetart']), 'summonDamageHundredths': integer(dispel['nativeFields']['DataB1'], 100)})
    cyclone_buff = buff_data(combat, cyclone['nativeFields']['BuffID1'].split(',')[0])
    cyclone.update({'buff': cyclone_buff, 'effect': original_effect(combat, cyclone_buff['nativeFunctions']['Effectart']), 'sound': 'brewmasterCyclone'})
    wind.update({'buff': buff_data(combat, wind['nativeFields']['BuffID1']), 'fadeMs': integer(wind['nativeFields']['DataA1'], 1000), 'speedBasisPoints': integer(wind['nativeFields']['DataB1'], 10000), 'damageHundredths': integer(wind['nativeFields']['DataC1'], 100), 'sound': 'brewmasterWind'})
    sounds = {split['sound']: label_sound(combat, split['nativeFunctions']['Effectsound']), wind['sound']: label_sound(combat, wind['nativeFunctions']['Effectsound']), cyclone['sound']: label_sound(combat, cyclone_buff['nativeFunctions']['Effectsoundlooped'])}
    hero = combat.unit('Npbm')
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        combat.resource(portrait)
    taverns = [unit['type'] for unit in combat.scene['units'] if 'Npbm' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')]
    if len(taverns) != 1:
        raise ValueError('Pandaren Brewmaster placed tavern changed')
    events = model_audio(combat, {path for path in combat.resources - before if path.endswith('.mdx')})
    return {
        'heroSpec': {'key': 'brewmaster', 'id': 'Npbm', 'abilities': skills, 'tavern': taverns[0], 'button': [integer(value) for value in combat.func['Npbm']['Buttonpos'].split(',')]},
        'abilities': abilities, 'summonedUnits': units, 'explicitSounds': sounds, 'modelSoundEvents': events,
        'appearance': {'nativeSequences': original_effect(combat, hero['model'])['nativeSequences'], 'rawHeroAbilityOrder': raw},
        'sourceFunctions': {name: hashlib.sha256(body.encode('latin1')).hexdigest() for name, body in bodies.items()},
        'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'Native AHtc area clipping, ANdh release and overlap, ANdb critical and evasion interaction with GT1 and A2XT',
            'ANef launch and landing clocks, formation and spawn collision, split owner inventory, survivor order and death attribution',
            'Spirit cast and attack timing, duration on spell-resistant opponents, immunities, Cyclone motion, dispel filters and Wind Walk reveal flags',
            'Awar damage type, Apig and A04I first pulse and overlap and passive bonuses during Split',
        ],
    }
