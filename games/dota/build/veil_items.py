import re

from economy_data import integer, rawcode
from venomancer_data import original_effect


def capture(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Missing 6.83d veil item field ' + pattern)
    return match


def period(body):
    return integer(capture(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)


def active_item(combat, catalog, ident, ability, kind, functions):
    item = catalog[ident]
    row = item['nativeAbilities'][ability]
    if item['abilities'][0] != ability or not item['usable']:
        raise ValueError('Unexpected item active ability ' + ident)
    source = {name: combat.function(name) for name in functions.split()}
    active = {
        'type': 'veil', 'kind': kind, 'abilityId': ability, 'target': 'anyUnit' if kind == 'blade' else 'self',
        'cooldownMs': integer(row.get('Cool1', 0), 1000), 'castRange': integer(row.get('Rng1', 0)),
        'manaCostHundredths': integer(row.get('Cost1', 0), 100), 'effects': [], 'managesVisuals': True,
        'sourceFunctions': list(source), 'nativeRuntimeObserved': False,
    }
    return active, source, row


def wind_walk(combat, catalog):
    active, body, row = active_item(combat, catalog, 'I09H', 'A017', 'wind', '')
    if row['code'] != 'AOwk' or row['DataD1'] != '1':
        raise ValueError('Unexpected Wind Walk parent or attack flag')
    active.update({
        'durationMs': integer(row['HeroDur1'], 1000), 'fadeMs': integer(row['DataA1'], 1000),
        'moveBasisPoints': integer(row['DataB1'], 10000), 'backstab': integer(row['DataC1'], 100),
        'buff': row['BuffID1'], 'soundLabel': combat.ability_func[active['abilityId']]['Effectsound'],
    })
    return active


def stationary(combat, catalog, ident, ability, kind, names):
    active, body, row = active_item(combat, catalog, ident, ability, kind, names)
    guard, cast, tick, hold = body.values()
    hide = rawcode(capture(tick, r'UnitAddAbility\(I01,(\d+)\)')[1])
    hidden = combat.tables['AbilityData'][hide]
    native = combat.ability_func[hide]
    if row['code'] != 'AOwk' or hidden['code'] != 'Aivs' or 'IssueImmediateOrder(P7I,"holdposition")' not in hold:
        raise ValueError('Unexpected native fade profile')
    art = original_effect(combat, capture(cast, r'local string LUO="([^"]+)"')[1])
    reveal = original_effect(combat, native['Targetart'], native['Targetattach'])
    active.update({
        'gateKey': integer(capture(guard, r'\(\((\d+)\)\)\)\)==1')[1]),
        'holdMs': integer(capture(cast, r'TriggerRegisterTimerEvent\(t2,([\d.]+),false\)')[1], 1000),
        'pollMs': period(cast), 'fadeMs': integer(capture(tick, r'GetTriggerEvalCount\(t\)==R2I\(([\d.]+)/')[1], 1000),
        'durationMs': integer(hidden['HeroDur1'], 1000), 'hide': hide, 'buff': hidden['BuffID1'], 'initialBuff': row['BuffID1'],
        'proxy': rawcode(capture(tick, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]),
        'mounts': re.findall(r'AddSpecialEffectTarget\(LUO,P7I,"([^"]+)"\)', cast),
        'fadeEffect': art, 'revealEffect': reveal, 'effects': [art['model'], reveal['model']],
    })
    if kind == 'cape':
        resist = rawcode(capture(cast, r'IA1\(P7I,(\d+)\)')[1])
        passive, = [v for v in catalog[ident]['abilities'] if combat.tables['AbilityData'][v]['code'] == 'AIsr']
        limit = capture(tick, r'GetTriggerEvalCount\(t\)>R2I\((\w+)/')[1]
        if combat.tables['AbilityData'][resist]['code'] != 'AIsr':
            raise ValueError('Unexpected Glimmer Cape resistance spell')
        catalog[ident]['unresolvedAbilities'] = [key for key in catalog[ident]['unresolvedAbilities'] if key != passive]
        active.update({
            'limitMs': integer(capture(combat.jass, rf'(?m)^constant real {limit}=([\d.]+)$')[1], 1000),
            'resistAbility': resist, 'activeResistance': integer(combat.tables['AbilityData'][resist]['DataB1'], 10000),
            'passiveAbility': passive, 'passiveResistance': integer(combat.tables['AbilityData'][passive]['DataB1'], 10000),
        })
    return active


def ghost(combat, catalog, ident):
    active, body, row = active_item(combat, catalog, ident, 'A1AC', 'ghost', 'KGO KFO KEO RKI RYI RWI RXI')
    timer = body['KEO']
    poll = period(body['KFO'])
    last = integer(capture(timer, r'GetTriggerEvalCount\(t\)>(\d+)')[1])
    active.update({
        'marker': rawcode(capture(body['KFO'], r'UnitAddAbility\(P7I,(\d+)\)')[1]),
        'damageBasisPoints': integer(combat.misc['EtherealDamageBonus'].split(',')[0], 10000),
        'pollMs': poll, 'lastPoll': last, 'durationMs': poll * (last + 1),
        'cancelKey': integer(capture(timer, r'\(\((\d+)\)\)\)\)==1')[1]),
        'excludedTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', body['RWI'] + body['RXI'])],
    })
    return active


def blade(combat, catalog):
    active, body, row = active_item(combat, catalog, 'I0LT', 'A1QD', 'blade', 'KDO K9O SEI IJ1 ID1 K8O K7O K6O K5O NNI UYI P6I')
    cast, hit, timer = [body[key] for key in ['K9O', 'K8O', 'K6O']]
    projectile = capture(cast, r'IJ1\(P7I,P8I,(\d+),"K8O",(\d+),false\)')
    unit = combat.unit(rawcode(projectile[1]))
    formula = capture(cast, r'KCO\*([\d.]+)\+(\d+)')
    slow = rawcode(capture(hit, r'UnitAddAbility\(P8I,(\d+)\)')[1])
    slow_id = combat.tables['AbilityData'][slow]['DataA1']
    slow_row = combat.tables['AbilityData'][slow_id]
    text = capture(hit, r'UYI\("\+"\+I2S\(R2I\(PAI\)\),(\d+),P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    active.update({
        'projectile': {'id': unit['id'], 'height': unit['defaultFlyHeightFixed'] // 256, 'model': unit['model'], 'scale': unit['modelScale']},
        'speed': integer(projectile[2]), 'stepMs': period(body['IJ1']), 'effects': [unit['model']],
        'attributeFactor': integer(formula[1]), 'baseDamage': integer(formula[2]),
        'enemyMs': integer(capture(hit, r'local integer DC1=(\d+)')[1], 1000),
        'allyMs': integer(capture(hit, r'K7O\(P8I,(\d+)\)')[1], 1000),
        'marker': rawcode(capture(body['K7O'], r'UnitAddAbility\(P7I,(\d+)\)')[1]),
        'damageBasisPoints': integer(combat.misc['EtherealDamageBonus'].split(',')[0], 10000),
        'pollMs': period(body['K7O']), 'cancelKey': integer(capture(timer, r'\(\((\d+)\)\)\)\)==1')[1]),
        'slowBook': slow, 'slowId': slow_id, 'slowBuff': slow_row['BuffID1'], 'slowBasisPoints': -integer(slow_row['DataA1'], 10000),
        'slowLastPoll': integer(capture(body['K5O'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'floatingText': {
            'fontSizeMillionths': integer(text[2], 1000000), 'colorRgba': [integer(text[i]) for i in range(3, 7)],
            'height': integer(capture(body['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]),
            'velocityMillionths': [0, integer(capture(body['UYI'], r'SetTextTagVelocity\(tt,0,([\d.]+)\)')[1], 1000000)],
            'lifetimeMs': integer(text[1], 1000), 'fadeMs': integer(capture(body['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000),
            'visibility': 'target-visible-to-local-or-observer',
        },
    })
    return active


def build_veil_items(combat, catalog):
    return {
        'I09H': wind_walk(combat, catalog),
        'I0PB': stationary(combat, catalog, 'I0PB', 'A2N1', 'amulet', 'MYO MXO MVO MWO'),
        'I0PM': stationary(combat, catalog, 'I0PM', 'A2R1', 'cape', 'M0O LQO LTO LRO'),
        'I0JI': ghost(combat, catalog, 'I0JI'), 'I0HN': ghost(combat, catalog, 'I0HN'),
        'I0LT': blade(combat, catalog),
    }
