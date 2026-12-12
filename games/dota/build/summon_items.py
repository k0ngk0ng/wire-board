import re

from chen_data import rect_center
from economy_data import integer, rawcode
from extract import string_sections
from jakiro_data import resource_closure
from natures_prophet_data import original_effect, original_lightning


def original(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Original summon item expression differs at ' + pattern)
    return match


def code(body, pattern):
    return rawcode(original(body, pattern)[1])


def timer(body):
    return integer(original(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),')[1], 1000)


def text_profile(body):
    return {
        'lifetimeMs': integer(original(body, r'SetTextTagLifespan\(t,([\d.]+)\)')[1], 1000),
        'fadeMs': integer(original(body, r'SetTextTagFadepoint\(t,([\d.]+)\)')[1], 1000),
        'height': integer(original(body, r'SetTextTagPosUnit\(t,.*?,([\d.]+)\)')[1]),
        'fontSizeMillionths': integer(original(body, r'SetTextTagText\(t,.*?,([\d.]+)\)')[1], 1000000),
        'velocityMillionths': [integer(value, 1000000) for value in original(body, r'SetTextTagVelocity\(t,([\d.]+),([\d.]+)\)').groups()],
        'colorRgba': [integer(value) for value in original(body, r'SetTextTagColor\(t,(\d+),(\d+),(\d+),(\d+)\)').groups()],
        'visibility': 'recipient'
    }


def command(combat, ident, target):
    row = combat.ability(ident)
    row['target'] = target
    row['animation'] = combat.ability_func[ident].get('Animnames', 'spell').replace(',', ' ')
    return row


def build_midas(combat, bodies, active, excluded):
    fields = combat.ability_func[active['abilityId']]
    row = combat.tables['AbilityData'][active['abilityId']]
    script = bodies['N4O']
    if active['abilityId'] != code(bodies['N6O'], r'GetSpellAbilityId\(\)==(\d+)') or row['code'] != 'ANab' or 'GetKillingUnit()==P7I' not in script or 'call KillUnit(P8I)' not in script:
        raise ValueError('Original Hand of Midas trigger changed')
    levels = [integer(value) for value in re.findall(r'return (\d+)\n', bodies['SQI'])]
    formula = original(bodies['SQI'], r'SUI<=(\d+) then\nreturn R2I\(([\d.]+)\*SUI\*SUI\+([\d.]+)\*SUI\+(\d+)\)')
    for level in range(len(levels) + 1, integer(formula[1]) + 1):
        levels.append((integer(formula[2], 100) * level * level + integer(formula[3], 100) * level) // 100 + integer(formula[4]))
    active.update({
        'gold': integer(original(script, r'OL1\(GetOwningPlayer\(P7I\),P8I,(\d+)\)')[1]),
        'experienceBasisPoints': integer(original(script, r'R2I\(SQI\(SUI\)\*([\d.]+)\)')[1], 10000),
        'experienceByLevel': levels,
        'excludedTypes': excluded,
        'marker': row['BuffID1'],
        'projectile': {**original_effect(combat, fields['Missileart']), 'speed': integer(fields['Missilespeed']), 'arcBasisPoints': integer(fields['Missilearc'], 10000), 'homing': fields['MissileHoming'] == '1'},
        'art': original_effect(combat, original(script, r'AddSpecialEffect\("([^"]+)"')[1]),
        'floatingText': text_profile(bodies['OL1']),
        'pendingNativeChecks': ['ANab hit and initial acid tick timing, target death before the golden missile arrives']
    })


def build_helm(combat, bodies, active, excluded):
    script = bodies['YFO']
    if active['abilityId'] != code(script, r'GetSpellAbilityId\(\)==(\d+)') or 'SetUnitOwner(GetSpellTargetUnit(),GetOwningPlayer(GetTriggerUnit()),true)' not in script or 'call KillUnit(u)' not in script or 'call QSI(GetSpellTargetUnit())' not in script:
        raise ValueError('Original Dominate transfer changed')
    native = [rawcode(value) for value in re.findall(r'(?:UnitAddAbility|IA1)\(GetSpellTargetUnit\(\),(\d+)\)', script)]
    bonus = combat.tables['AbilityData'][native[-1]]
    if bonus['code'] != 'AIml':
        raise ValueError('Unexpected Dominate maximum life modifier')
    active.update({
        'excludedTypes': excluded,
        'nativeAbilities': native,
        'markerKey': integer(original(bodies['YEO'], r'GetHandleId\(\(GetFilterUnit\(\)\)\)\),\(\((\d+)\)\)')[1]),
        'bonusLife': integer(bonus['DataA1']),
        'lifeBuff': bonus['BuffID1'],
        'art': original_effect(combat, combat.ability_func[active['abilityId']]['Targetart']),
        'pendingNativeChecks': ['Original ANcl target-class handling and current life after AIml maximum life increase']
    })


def controllable_unit(combat, ident):
    unit = combat.unit(ident)
    portrait = unit['model'][:-4] + '_portrait.mdx'
    unit['portrait'] = combat.resource(portrait) if combat.store.contains(portrait) else unit['model']
    return unit


def build_book(combat, bodies, active, rank):
    script = bodies['Y7O']
    entries = re.findall(r'GetSpellAbilityId\(\)==(\d+) then\nset YAO=(\d+)\nset YBO=(\d+)', script)
    ability_id, archer, warrior = [rawcode(value) for value in entries[rank - 1]]
    if ability_id != active['abilityId'] or 'call ForGroup(g,function Y4O)' not in script or 'call KillUnit(GetEnumUnit())' not in bodies['Y4O']:
        raise ValueError('Original Necronomicon summoning or replacement changed')
    definitions = {value: controllable_unit(combat, value) for value in [archer, warrior]}
    table = combat.tables['AbilityData']
    abilities = {value: {table[ident]['code']: ident for ident in unit['nativeAbilityIds']} for value, unit in definitions.items()}
    burn = abilities[archer]['AEmb']
    aura = abilities[archer]['AOae']
    feedback = abilities[warrior]['Afbk']
    aura_fields = combat.ability_func[aura]
    aura_effect = combat.ability_func[table[aura]['BuffID1']]
    burn_fields = combat.ability_func[burn]
    if 'Adts' in abilities[warrior]:
        sight = abilities[warrior]['Adts']
        fields = combat.ability_func[sight]
        definitions[warrior]['trueSightRadius'] = integer(table[sight]['Rng1'])
        definitions[warrior]['trueSightEffect'] = original_effect(combat, fields['Casterart'], fields['Casterattach'])
    will = {rawcode(key): integer(value) for key, value in re.findall(r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+) then\ncall P6I\(GetDyingUnit\(\),ZMO\(GetKillingUnit\(\)\),1,(\d+)\)', bodies['ZNO'])}
    duration = original(script, r'UnitApplyTimedLife\(Y8O,(\d+),(\d+)\)')
    effect = original(script, r'AddSpecialEffectTarget\("([^"]+)",Y8O,"(\w+)"\)')
    active.update({
        'rank': rank,
        'archer': archer,
        'warrior': warrior,
        'lifeBuff': rawcode(duration[1]),
        'lifeMs': integer(duration[2], 1000),
        'sourceTypeKey': integer(original(script, r'SaveInteger\(LY,\(GetHandleId\(Y8O\)\),\((\d+)\)')[1]),
        'spawnOffsetDistance': integer(original(script, r'GetUnitX\(P7I\)\+(\d+)\*Cos\(a\)')[1]),
        'summonedUnits': definitions,
        'abilities': {burn: command(combat, burn, 'unit')},
        'art': original_effect(combat, effect[1], effect[2]),
        'lastWill': will[warrior],
        'proxyMarker': code(bodies['ZMO'], r'GetUnitAbilityLevel\(u,(\d+)\)==0'),
        'burn': {
            'ability': burn,
            'amount': integer(table[burn]['DataA1']),
            'castPointMs': integer(combat.tables['UnitWeapons'][archer]['castpt'], 1000),
            'delayMs': integer(table[burn]['DataB1'], 1000),
            'lineMs': integer(table[burn]['DataC1'], 1000),
            'art': original_effect(combat, burn_fields['Targetart']),
            'lightning': original_lightning(combat, burn_fields['LightningEffect'])
        },
        'feedback': {
            'ability': feedback,
            'amount': integer(table[feedback]['DataA1']),
            'factorBasisPoints': integer(table[feedback]['DataB1'], 10000),
            'art': original_effect(combat, combat.ability_func[feedback]['Specialart'])
        },
        'aura': {
            'ability': aura,
            'buff': table[aura]['BuffID1'],
            'radius': integer(table[aura]['Area1']),
            'moveBasisPoints': integer(table[aura]['DataA1'], 10000),
            'attackBasisPoints': integer(table[aura]['DataB1'], 10000),
            'casterArt': original_effect(combat, aura_fields['Targetart'], aura_fields['Targetattach']),
            'art': original_effect(combat, aura_effect['Targetart'], aura_effect['Targetattach'])
        },
        'pendingNativeChecks': ['AEmb channel and damage timing, Afbk stacking and AOae refresh timing with overlapping sources']
    })


def courier_unit(combat, ident):
    unit = controllable_unit(combat, ident)
    if integer(combat.tables['UnitWeapons'][ident].get('weapsOn', 0)) != 0:
        raise ValueError('Active courier attack unexpectedly enabled')
    unit.update({'role': 'courier', 'attackMin': 0, 'attackMax': 0, 'attackProjectileSpeed': 0, 'projectile': None, 'range': 0, 'abilities': unit['nativeAbilityIds']})
    profile = {key.lower(): value for key, value in combat.func[ident].items()}
    if profile.get('animprops') == 'alternate' and 'stand alternate' in original_effect(combat, unit['model'])['nativeSequences']:
        unit['animationProperties'] = ['alternate']
    return unit


def build_courier(combat, bodies, active, flying, aliases):
    script = bodies['WAO' if flying else 'W8O']
    pool = bodies['W7O' if flying else 'W6O']
    entries = [rawcode(value) for value in re.findall(r'(?m)^return (\d+)$', pool) if value != '0']
    pools = {'sentinel': [entries[0], entries[1], entries[1]], 'scourge': [entries[0], entries[2], entries[2]]} if flying else {'sentinel': entries[:6], 'scourge': entries[6:]}
    types = [rawcode(value) for value in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', bodies['RXI' if flying else 'RWI'])]
    table = combat.tables['AbilityData']
    transforms = {rawcode(old): table[rawcode(new)]['UnitID1'] for old, new in re.findall(r'WSO==(\d+) then\nset WDO=(\d+)', bodies['WMO']) if rawcode(old) in types}
    if set(transforms) != set(types) or not set(transforms.values()) <= set(types):
        raise ValueError('Incomplete original courier transformation family')
    command_ids = [code(bodies[name], r'GetSpellAbilityId\(\)==(\d+)') for name in ['KRO', 'HCO', 'X1O']]
    command_ids.append(rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['KRO'])[1]))
    burst = code(bodies['M5O'], r'GetSpellAbilityId\(\)==(\d+)')
    if flying:
        command_ids.append(burst)
    definitions = {value: courier_unit(combat, value) for value in types}
    protection = 'A2XM' if flying else 'A29N'
    reincarnation = table[protection]['DataA1']
    if any(protection not in unit['nativeAbilityIds'] for unit in definitions.values()):
        raise ValueError('Unexpected courier reincarnation book')
    team_rewards = [integer(value) for value in re.findall(r'(?:local integer|set) R4I=(\d+)', bodies['CIO'])]
    revival = [integer(value, 1000) for value in re.findall(r'(?:local integer|set) BUO=(\d+)', bodies['BRO'])]
    if revival[int(flying)] != integer(table[reincarnation]['DataA1'], 1000):
        raise ValueError('Courier timer and native reincarnation disagree')
    fountain = [[integer(value) for value in original(bodies['main'], r'set ' + name + r'=CreateUnit\(p,\d+,([-\d.]+),([-\d.]+),').groups()] for name in ['IV', 'GX']]
    secret = [[integer(x), integer(y)] for x, y in re.findall(r'set x=(-?\d+)\nset y=(-?\d+)', bodies['KTO'])]
    homes = [rect_center(bodies['main'], value) for value in re.findall(r'set x=GetRectCenterX\((\w+)\)', bodies['KSO'])]
    drop_areas = [[integer(entry) for entry in original(bodies['main'], r'set ' + name + r'=Rect\(([^)]+)\)')[1].split(',')] for name in re.findall(r'RegionAddRect\(r,(\w+)\)', bodies['HBO'])]
    flight = table[burst]
    buff = combat.ability_func[flight['BuffID1']]
    active.update({
        'nativeUnitId': table[active['abilityId']]['UnitID1'],
        'flying': flying,
        'unitPools': pools,
        'commands': command_ids,
        'abilities': {ident: command(combat, ident, 'none') for ident in command_ids},
        'summonedUnits': definitions,
        'transforms': transforms,
        'randomTransforms': [table[rawcode(value)]['UnitID1'] for value in re.findall(r'GetRandomInt\(1,10\)(?:==1|<3) then\nset WDO=(\d+)', bodies['WMO'])],
        'spawnOffsetDistance': 0 if flying else integer(original(script, r'W9O,x\+(\d+)\*Cos')[1]),
        'upgradeItem': aliases['YG0'],
        'excludedItems': [aliases['VL0'], *(rawcode(value) for value in re.findall(r'i==(\d+)', bodies['C8O']))],
        'immuneAbility': 'A1VV',
        'upgradeStageMs': timer(bodies['X6O']),
        'flyHeight': integer(original(bodies['XOO'], r'SetUnitFlyHeight\(W9O,(\d+),0\)')[1]),
        'teamGold': team_rewards[0 if flying else 1],
        'floatingText': text_profile(bodies['C0O']),
        'reviveMs': revival[int(flying)],
        'returnBeforeReviveMs': integer(original(bodies['BRO'], r'if BQO==(\d+) then\ncall SetUnitPosition')[1], 1000),
        'invulnerableRadius': integer(original(bodies['C1O'], r',x,y\)<(\d+)')[1]),
        'checkMs': timer(bodies['COO']),
        'fountains': fountain,
        'home': homes,
        'dropAreas': drop_areas,
        'secretShops': secret,
        'burstSpeed': integer(original(bodies['M3O'], r'H61\(P7I,H71,H81,(\d+)\)')[1]),
        'burstMs': integer(flight['Dur1'], 1000),
        'burstBuff': flight['BuffID1'],
        'burstArt': original_effect(combat, buff['Targetart'], buff['Targetattach']),
        'extraMeleeBasisPoints': integer(original(bodies['W2O'], r'GetEventDamage\(\)\*([\d.]+)')[1], 10000) if flying else 0,
        'pendingMechanics': [],
        'pendingNativeChecks': ['Native transport inventory ownership and transformation timing', 'Courier reincarnation timer phase and burst movement interpolation over terrain']
    })


def build_summon_items(combat, catalog):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item', 'Orc']:
            for key, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, row)
    aliases = {alias: key for key, item in catalog.items() for alias in item['aliases']}
    midas = 'NAO N6O N5O N4O Y5O SQI OL1'.split()
    helm = 'NAO YFO YEO Y5O QSI'.split()
    book = 'NAO YCO Y7O Y6O Y5O Y4O ZNO ZMO P6I'.split()
    courier = 'NAO WBO W8O W6O WAO W7O COO C1O CIO BRO C0O C8O W2O W3O W4O KRO KSO KTO HBO HCO X1O XIO WMO WCO X6O X4O X2O XOO M5O M4O M3O H61 RWI RXI main'.split()
    bodies = {name: combat.function(name) for name in dict.fromkeys([*midas, *helm, *book, *courier])}
    excluded = [rawcode(value) for value in re.findall(r'i==(\d+)', bodies['Y5O'])]
    result = {}

    def base(item, kind, target, functions):
        ident = catalog[item]['abilities'][0]
        native = combat.tables['AbilityData'][ident]
        active = {
            'type': kind, 'target': target, 'abilityId': ident,
            'cooldownMs': integer(native.get('Cool1', 0), 1000),
            'manaCostHundredths': integer(native.get('Cost1', 0), 100),
            'castRange': integer(native.get('Rng1', 0)),
            'effects': [],
            'nativeVisualFields': combat.ability_func[ident],
            'sourceFunctions': functions,
            'sourceHashes': {name: combat.functions[name]['sha256'] for name in functions},
            'nativeRuntimeObserved': False
        }
        result[item] = active
        return active

    build_midas(combat, bodies, base('I06D', 'midas', 'unit', midas), excluded)
    build_helm(combat, bodies, base('I08T', 'dominate', 'unit', helm), excluded)
    for rank, ident in enumerate(['I09T', 'I09X', 'I09Y'], start=1):
        build_book(combat, bodies, base(ident, 'necronomicon', 'self', book), rank)
    for ident in ['I05J', 'I01D']:
        build_courier(combat, bodies, base(ident, 'courier', 'self', courier), ident == 'I01D', aliases)
    resource_closure(combat, {path for path in combat.resources - before if path.endswith('.mdx')})
    return result
